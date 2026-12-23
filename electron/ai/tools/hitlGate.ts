import { createHash } from 'node:crypto';
import type {
  Countdown,
  DailyJournal,
  DailyWater,
  DBData,
  SleepRecord,
  WaterIntake,
  WeeklyReview,
} from '../../../src/types';
import type {
  AgentExpectedVersion,
  AgentToolRiskTier,
} from '../../../src/types/aiAgent';
import { canonicalizeJsonValue } from '../toolSchemaFreeze';
import { containsSensitiveCredential } from '../memory/memoryGuards';

export interface ClassifyWriteRiskInput {
  toolName: string;
  args?: Record<string, unknown>;
  isProactiveSuggestion?: boolean;
  targetCount?: number;
  overwritesExisting?: boolean;
}

export interface ExpectedVersionRef {
  collection: keyof DBData;
  entityId: string;
  date?: string;
}

export interface VersionConflict {
  collection: string;
  entityId: string;
  expected: string | null;
  actual: string | null;
  reason: string;
}

export interface VerifyExpectedVersionsInput {
  snapshot: DBData;
  expectedVersions: AgentExpectedVersion[];
  readNoteContentHash?: (notePath: string) => Promise<string | null>;
}

export type VerifyExpectedVersionsResult =
  | { ok: true }
  | { ok: false; conflicts: VersionConflict[] };

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const TIER_C_EXACT_TOOLS = new Set<string>([
  'system.clear_all',
  'db.clear_all',
  'settings.api_key',
  'settings.privacy',
  'records.hard_delete',
  'tasks.hard_delete',
]);

const TIER_C_TOKEN_PATTERN =
  /(?:^|[._-])(hard_?delete|permanently_?delete|clear_?all|api_?key|privacy|secrets?)(?:$|[._-])/i;

const TIER_B_EXACT_TOOLS = new Set<string>([
  'journal.replaceDay',
  'weeklyReview.replace',
  'weeklyReview.softDelete',
  'semester.upsert',
  'tasks.batch_reschedule',
  'tasks.batch_update',
  'course.setException',
]);

const NOTES_READ_ONLY_TOOLS = new Set<string>([
  'notes.list_tree',
  'notes.search',
  'notes.read',
  'notes.meta_get',
]);

const TIER_A_EXACT_TOOLS = new Set<string>([
  'task.create',
  'task.markStatus',
  'task.updateFields',
  'task.restore',
  'taskOccurrence.upsert',
  'taskProgress.set_status',
  'diet.create',
  'diet.update',
  'dietFavorite.upsert',
  'water.setAmount',
  'water.set_goal',
  'water.restore_intake',
  'focusLog.create',
  'focusLog.restore',
  'habit.checkIn',
  'habit.create',
  'habit.update',
  'countdown.upsert',
  'progress.log',
  'journal.appendDailySummary',
  'journal.update_meta',
  'weeklyReview.append',
  'reflectionLetter.generate_or_save',
  'reflectionLetter.act',
  'course.upsert',
  'sleep.upsert',
  'sleep.batch_upsert',
  'settings.update_public',
  'memory.save_fact',
  'memory.save_commitment',
  'memory.consolidate',
  'profile.propose_update',
  'focus.start',
  'focus.pause',
  'focus.resume',
  'focus.stop',
  'focus.set_idle_preview',
  'focus.floating_control',
]);

const TASK_HIGH_IMPACT_FIELDS = [
  'title',
  'planDate',
  'startDate',
  'endDate',
  'dateMode',
  'recurringRule',
  'progressConfig',
  'projectKind',
] as const;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const hasTierCFlagInRecord = (record: Record<string, unknown>): boolean =>
  record.hardDelete === true
  || record.clearAll === true
  || record.modifySecrets === true;

const hasTierCArgs = (args?: Record<string, unknown>): boolean => {
  if (!isPlainRecord(args)) {
    return false;
  }

  if (hasTierCFlagInRecord(args)) {
    return true;
  }

  if (isPlainRecord(args.changes) && hasTierCFlagInRecord(args.changes)) {
    return true;
  }

  return false;
};

const hasOverwriteArgs = (args?: Record<string, unknown>): boolean => {
  if (!isPlainRecord(args)) {
    return false;
  }

  if (args.overwrite === true || args.mode === 'overwrite') {
    return true;
  }

  if (
    isPlainRecord(args.changes)
    && (args.changes.overwrite === true || args.changes.mode === 'overwrite')
  ) {
    return true;
  }

  return false;
};

const isTierBToolName = (toolName: string): boolean =>
  TIER_B_EXACT_TOOLS.has(toolName)
  || toolName.endsWith('.softDelete')
  || toolName.endsWith('.soft_delete')
  || toolName.endsWith('.softDeleteIntake')
  || toolName.endsWith('.delete')
  || toolName.endsWith('.archive')
  || (toolName.startsWith('notes.') && !NOTES_READ_ONLY_TOOLS.has(toolName));

const hasHighImpactTaskFieldChange = (args?: Record<string, unknown>): boolean => {
  if (!isPlainRecord(args)) {
    return false;
  }

  const changes = isPlainRecord(args.changes) ? args.changes : args;
  return TASK_HIGH_IMPACT_FIELDS.some(
    (field) => Object.prototype.hasOwnProperty.call(changes, field) && changes[field] !== undefined,
  );
};

const hasHabitArchiveMutation = (args?: Record<string, unknown>): boolean => {
  if (!isPlainRecord(args)) {
    return false;
  }
  if (args.archived === true) {
    return true;
  }
  return isPlainRecord(args.changes) && args.changes.archived === true;
};

const hasWellnessWritesToggleMutation = (args?: Record<string, unknown>): boolean => {
  if (!isPlainRecord(args)) {
    return false;
  }
  const patch = isPlainRecord(args.patch) ? args.patch : args;
  return isPlainRecord(patch.ai) && patch.ai.allowWellnessWrites !== undefined;
};

export const SENSITIVE_SETTINGS_KEYS = new Set<string>([
  'apiKey',
  'searchApiKey',
  'notesRootPath',
  'notesCustomPath',
  'exportPath',
  'avatar',
  'baseUrl',
  'providerPreset',
  'model',
  'lastValidatedAt',
  'lastValidation',
  'webSearch',
  'tavilyApiKey',
  'bochaApiKey',
  'api_key',
  'accessToken',
  'refreshToken',
  'secret',
  'password',
]);

export const PUBLIC_SETTINGS_SECTIONS = [
  'general',
  'companion',
  'schedule',
  'focus',
  'notifications',
  'interface',
  'diet',
  'dailySummary',
  'ai',
] as const;

export const findSensitiveSettingsField = (value: unknown, pathPrefix = ''): string | null => {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const hit = findSensitiveSettingsField(value[i], `${pathPrefix}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (!isPlainRecord(value)) {
    if (typeof value === 'string' && containsSensitiveCredential(value).matched) {
      return pathPrefix || 'value';
    }
    return null;
  }
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_SETTINGS_KEYS.has(k)) {
      return pathPrefix ? `${pathPrefix}.${k}` : k;
    }
    const nested = findSensitiveSettingsField(v, pathPrefix ? `${pathPrefix}.${k}` : k);
    if (nested) return nested;
  }
  return null;
};

export interface SplitMixedRiskSettingsResult {
  safeArgs: { patch: Record<string, unknown> };
  permissionArgs: { patch: { ai: { allowWellnessWrites: unknown } } };
}

/**
 * 当单次 `settings.update_public` 调用同时混装常规公开设置（Tier A）与
 * `ai.allowWellnessWrites` 高敏健康写入权限开关（Tier B）时，拆分为两条独立调用，
 * 使安全设置先立即生效并自带独立撤销凭据，仅对高敏权限开关弹出确认卡片。
 * 若入参包含任何 Tier C 标记、敏感配置字段或明文凭证，返回 `null` 不拆分，交由原工具整体拒止。
 */
export const splitMixedRiskSettingsPatch = (
  rawArgs?: Record<string, unknown>,
): SplitMixedRiskSettingsResult | null => {
  if (!isPlainRecord(rawArgs)) {
    return null;
  }
  if (hasTierCArgs(rawArgs) || findSensitiveSettingsField(rawArgs) !== null) {
    return null;
  }

  let sourcePatch: Record<string, unknown>;
  if (rawArgs.patch !== undefined) {
    if (!isPlainRecord(rawArgs.patch)) {
      return null;
    }
    sourcePatch = rawArgs.patch;
  } else {
    const picked: Record<string, unknown> = {};
    for (const section of PUBLIC_SETTINGS_SECTIONS) {
      if (rawArgs[section] !== undefined) {
        picked[section] = rawArgs[section];
      }
    }
    sourcePatch = picked;
  }

  if (!isPlainRecord(sourcePatch.ai) || sourcePatch.ai.allowWellnessWrites === undefined) {
    return null;
  }

  const safePatch: Record<string, unknown> = {};
  for (const [section, value] of Object.entries(sourcePatch)) {
    if (value === undefined) continue;
    if (section === 'ai') {
      const safeAi: Record<string, unknown> = {};
      for (const [aiKey, aiVal] of Object.entries(sourcePatch.ai)) {
        if (aiKey === 'allowWellnessWrites' || aiVal === undefined) continue;
        safeAi[aiKey] = structuredClone(aiVal);
      }
      if (Object.keys(safeAi).length > 0) {
        safePatch.ai = safeAi;
      }
      continue;
    }
    if (isPlainRecord(value) && Object.keys(value).length === 0) {
      continue;
    }
    safePatch[section] = structuredClone(value);
  }

  if (Object.keys(safePatch).length === 0) {
    return null;
  }

  return {
    safeArgs: { patch: safePatch },
    permissionArgs: {
      patch: {
        ai: {
          allowWellnessWrites: sourcePatch.ai.allowWellnessWrites,
        },
      },
    },
  };
};

/**
 * Classifies a write tool invocation into Tier A (auto reversible), Tier B (HITL pause),
 * or Tier C (hard-blocked forever).
 */
export const classifyWriteRisk = (input: ClassifyWriteRiskInput): AgentToolRiskTier => {
  const toolName = input.toolName.trim();

  if (
    toolName.startsWith('blocked.')
    || TIER_C_EXACT_TOOLS.has(toolName)
    || TIER_C_TOKEN_PATTERN.test(toolName)
    || hasTierCArgs(input.args)
  ) {
    return 'tier_c';
  }

  if (NOTES_READ_ONLY_TOOLS.has(toolName) || toolName === 'tools.load_extra') {
    return 'read';
  }

  if (input.isProactiveSuggestion === true) {
    return 'tier_b';
  }

  if (isPlainRecord(input.args) && input.args.requireConfirmation === true) {
    return 'tier_b';
  }

  if (input.targetCount != null && input.targetCount > 1) {
    return 'tier_b';
  }

  if (input.overwritesExisting === true || hasOverwriteArgs(input.args)) {
    return 'tier_b';
  }

  if (isTierBToolName(toolName)) {
    return 'tier_b';
  }

  if (toolName === 'task.updateFields' && hasHighImpactTaskFieldChange(input.args)) {
    return 'tier_b';
  }

  if (toolName === 'habit.update' && hasHabitArchiveMutation(input.args)) {
    return 'tier_b';
  }

  if (toolName === 'settings.update_public' && hasWellnessWritesToggleMutation(input.args)) {
    return 'tier_b';
  }

  if (TIER_A_EXACT_TOOLS.has(toolName)) {
    return 'tier_a';
  }

  return 'tier_b';
};

/**
 * Computes a deterministic SHA-256 hex idempotency key from the invocation tuple
 * using canonicalized JSON serialization.
 */
export const computeIdempotencyKey = (
  runId: string,
  toolCallId: string,
  toolName: string,
  args: Record<string, unknown>,
): string => {
  const canonicalPayload = canonicalizeJsonValue({
    runId,
    toolCallId,
    toolName,
    args,
  });

  return createHash('sha256')
    .update(JSON.stringify(canonicalPayload), 'utf8')
    .digest('hex');
};

const computeTextHash = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

interface VersionedEntityLike {
  id?: string;
  date?: string;
  updatedAt?: string;
  createdAt?: string;
  deletedAt?: string | null;
}

const isActiveEntity = (item: VersionedEntityLike): boolean => !item.deletedAt;

const readEntityVersion = (item: VersionedEntityLike): string | null =>
  item.updatedAt ?? item.createdAt ?? null;

const findActiveWaterIntake = (
  records: readonly DailyWater[],
  intakeId: string,
  date?: string,
): WaterIntake | undefined => {
  const candidateDays = date
    ? records.filter((record) => record.date === date && !record.deletedAt)
    : records.filter((record) => !record.deletedAt);

  for (const dayRecord of candidateDays) {
    const match = (dayRecord.intakes ?? []).find(
      (intake) => intake.intakeId === intakeId && !intake.deletedAt,
    );
    if (match) {
      return match;
    }
  }

  return undefined;
};

const lookupCollectionVersion = (
  snapshot: DBData,
  collection: string,
  entityId: string,
  date?: string,
): {
  exists: boolean;
  version: string | null;
  contentHash?: string | null;
} => {
  if (collection === 'journals') {
    const journalMap = snapshot.journals ?? {};
    const key = date ?? entityId.replace(/^journal:/, '');
    const journal: DailyJournal | undefined = journalMap[key] ?? journalMap[entityId];
    if (!journal) {
      return { exists: false, version: null };
    }
    if (journal.updatedAt) {
      return { exists: true, version: journal.updatedAt };
    }
    return {
      exists: true,
      version: null,
      contentHash: computeTextHash(journal.lifeLog ?? ''),
    };
  }

  if (collection === 'waterRecords') {
    const waterRecords = snapshot.waterRecords ?? [];
    const byRecordId = waterRecords.find(
      (record) => record.id === entityId && !record.deletedAt,
    );
    if (byRecordId) {
      return {
        exists: true,
        version: readEntityVersion(byRecordId),
      };
    }

    const intake = findActiveWaterIntake(waterRecords, entityId, date);
    if (intake) {
      return {
        exists: true,
        version: intake.updatedAt ?? intake.createdAt ?? null,
      };
    }

    if (date && entityId === date) {
      const byDate = waterRecords.find(
        (record) => record.date === date && !record.deletedAt,
      );
      if (byDate) {
        return {
          exists: true,
          version: readEntityVersion(byDate),
        };
      }
    }

    return { exists: false, version: null };
  }

  if (collection === 'sleepRecords') {
    const sleepRecords: readonly SleepRecord[] = snapshot.sleepRecords ?? [];
    const byId = sleepRecords.find((record) => record.id === entityId && !record.deletedAt);
    if (byId) {
      return { exists: true, version: readEntityVersion(byId) };
    }
    const dateKey = ISO_DATE_PATTERN.test(entityId)
      ? entityId
      : !entityId && date
        ? date
        : undefined;
    if (dateKey) {
      const byDate = sleepRecords.find((record) => record.date === dateKey && !record.deletedAt);
      if (byDate) {
        return { exists: true, version: readEntityVersion(byDate) };
      }
    }
    return { exists: false, version: null };
  }

  if (collection === 'weeklyReviews') {
    const reviews: readonly WeeklyReview[] = snapshot.weeklyReviews ?? [];
    const byId = reviews.find((review) => review.id === entityId && !review.deletedAt);
    if (byId) {
      return { exists: true, version: readEntityVersion(byId) };
    }
    if (ISO_DATE_PATTERN.test(entityId)) {
      const byStartDate = reviews.find(
        (review) => review.startDate === entityId && !review.deletedAt,
      );
      if (byStartDate) {
        return { exists: true, version: readEntityVersion(byStartDate) };
      }
    }
    return { exists: false, version: null };
  }

  if (collection === 'countdowns') {
    const countdowns: readonly Countdown[] = snapshot.countdowns ?? [];
    const match = countdowns.find((item) => item.id === entityId);
    if (!match) {
      return { exists: false, version: null };
    }
    const version = (match as VersionedEntityLike).updatedAt ?? match.createdAt ?? null;
    return { exists: true, version };
  }

  const rawCollection = snapshot[collection as keyof DBData];
  if (!Array.isArray(rawCollection)) {
    return { exists: false, version: null };
  }

  const items = rawCollection as VersionedEntityLike[];
  const found = items.find((item) => item.id === entityId && isActiveEntity(item));
  if (!found) {
    return { exists: false, version: null };
  }

  return {
    exists: true,
    version: readEntityVersion(found),
  };
};

/**
 * Captures optimistic concurrency expected versions for target entities at approval-pause time.
 */
export const captureExpectedVersions = (
  snapshot: DBData,
  refs: ExpectedVersionRef[],
): AgentExpectedVersion[] =>
  refs.map((ref) => {
    const entityId = ref.collection === 'journals' && !ref.entityId
      ? (ref.date ?? '')
      : ref.entityId;
    const lookup = lookupCollectionVersion(snapshot, String(ref.collection), entityId, ref.date);

    return {
      collection: String(ref.collection),
      entityId,
      expectedUpdatedAt: lookup.version,
      ...(lookup.contentHash !== undefined ? { expectedContentHash: lookup.contentHash } : {}),
    };
  });

const verifyDbExpectedVersion = (
  snapshot: DBData,
  expectedVersion: AgentExpectedVersion,
): VersionConflict | null => {
  const { collection, entityId } = expectedVersion;

  if (expectedVersion.expectedContentHash !== undefined) {
    const expectedHash = expectedVersion.expectedContentHash ?? null;
    const actualState = lookupCollectionVersion(snapshot, collection, entityId);
    const actualHash = actualState.exists
      ? (actualState.contentHash ?? actualState.version ?? null)
      : null;

    if (actualHash !== expectedHash) {
      return {
        collection,
        entityId,
        expected: expectedHash,
        actual: actualHash,
        reason: expectedHash === null ? 'created_concurrently' : 'version_mismatch',
      };
    }
    return null;
  }

  const expected = expectedVersion.expectedUpdatedAt ?? null;
  const actualState = lookupCollectionVersion(snapshot, collection, entityId);
  const actual = actualState.exists ? actualState.version : null;

  if (expected === null) {
    if (actualState.exists) {
      return {
        collection,
        entityId,
        expected: null,
        actual,
        reason: 'created_concurrently',
      };
    }
    return null;
  }

  if (!actualState.exists) {
    return {
      collection,
      entityId,
      expected,
      actual: null,
      reason: 'missing_or_deleted',
    };
  }

  if (actual !== expected) {
    return {
      collection,
      entityId,
      expected,
      actual,
      reason: 'version_mismatch',
    };
  }

  return null;
};

/**
 * Synchronously validates DB-backed expected versions against a live/draft DBData snapshot.
 */
export const verifyExpectedVersionsSync = (
  snapshot: DBData,
  expectedVersions: readonly AgentExpectedVersion[],
): VerifyExpectedVersionsResult => {
  const conflicts: VersionConflict[] = [];

  for (const expectedVersion of expectedVersions) {
    if (expectedVersion.collection === 'notes' || expectedVersion.notePath !== undefined) {
      continue;
    }
    const conflict = verifyDbExpectedVersion(snapshot, expectedVersion);
    if (conflict) {
      conflicts.push(conflict);
    }
  }

  return conflicts.length === 0 ? { ok: true } : { ok: false, conflicts };
};

/**
 * Re-validates all expected versions (both DB collections and note file content hashes)
 * prior to committing a resumed Tier B mutation.
 */
export const verifyExpectedVersions = async (
  input: VerifyExpectedVersionsInput,
): Promise<VerifyExpectedVersionsResult> => {
  const conflicts: VersionConflict[] = [];

  for (const expectedVersion of input.expectedVersions) {
    const isNoteTarget =
      expectedVersion.collection === 'notes' || typeof expectedVersion.notePath === 'string';

    if (isNoteTarget) {
      const notePath = expectedVersion.notePath ?? expectedVersion.entityId;
      const expected = expectedVersion.expectedContentHash
        ?? expectedVersion.expectedUpdatedAt
        ?? null;

      if (!input.readNoteContentHash) {
        conflicts.push({
          collection: expectedVersion.collection,
          entityId: expectedVersion.entityId,
          expected,
          actual: null,
          reason: 'note_reader_unavailable',
        });
        continue;
      }

      const actual = await input.readNoteContentHash(notePath);
      if (expected === null && actual !== null) {
        conflicts.push({
          collection: expectedVersion.collection,
          entityId: expectedVersion.entityId,
          expected: null,
          actual,
          reason: 'created_concurrently',
        });
      } else if (expected !== null && actual === null) {
        conflicts.push({
          collection: expectedVersion.collection,
          entityId: expectedVersion.entityId,
          expected,
          actual: null,
          reason: 'missing_or_deleted',
        });
      } else if (actual !== expected) {
        conflicts.push({
          collection: expectedVersion.collection,
          entityId: expectedVersion.entityId,
          expected,
          actual,
          reason: 'content_hash_mismatch',
        });
      }
      continue;
    }

    const conflict = verifyDbExpectedVersion(input.snapshot, expectedVersion);
    if (conflict) {
      conflicts.push(conflict);
    }
  }

  return conflicts.length === 0 ? { ok: true } : { ok: false, conflicts };
};
