import { createHash } from 'node:crypto';
import { findPreferredSleepIndexByDate } from '../../../src/commands/wellness';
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
} from '../../../src/types/aiAgent';
import { canonicalizeJsonValue } from '../toolSchemaFreeze';
export {
  classifyWriteRisk,
  findSensitiveSettingsField,
  hasExplicitTierCFlagDeep,
  isWellnessWriteBlocked,
  isWellnessWriteTool,
  PUBLIC_SETTINGS_SECTIONS,
  SENSITIVE_SETTINGS_KEYS,
  splitMixedRiskSettingsPatch,
  WELLNESS_WRITE_BLOCKED_MESSAGE,
  WELLNESS_WRITE_TOOL_PREFIXES,
  type ClassifyWriteRiskInput,
  type SplitMixedRiskSettingsResult,
  type WellnessWriteSettingsLike,
} from './riskPolicy';

export interface ExpectedVersionRef {
  collection: keyof DBData;
  entityId: string;
  date?: string;
  role?: 'primary' | 'side_effect';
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
  readMemoryVersion?: (
    memoryId: string,
  ) => { updatedAt: string | null; contentHash: string | null } | null;
}

export type VerifyExpectedVersionsResult =
  | { ok: true }
  | { ok: false; conflicts: VersionConflict[] };

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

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
      contentHash: computeTextHash(JSON.stringify({
        lifeLog: journal.lifeLog ?? '',
        mood: journal.mood ?? null,
        starred: Boolean(journal.starred),
        showInLibrary: journal.showInLibrary !== false,
      })),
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
      const hitIdx = findPreferredSleepIndexByDate(sleepRecords, dateKey);
      if (hitIdx >= 0) {
        return { exists: true, version: readEntityVersion(sleepRecords[hitIdx]!) };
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
    const match = countdowns.find((item) => item.id === entityId && isActiveEntity(item as VersionedEntityLike));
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

  const items = rawCollection as Array<VersionedEntityLike & { archived?: boolean }>;
  const found =
    items.find((item) => item.id === entityId && isActiveEntity(item))
    ?? (collection === 'habits'
      ? items.find((item) => item.id === entityId && isActiveEntity(item) && item.archived === true)
      : undefined);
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
      ...(ref.date ? { date: ref.date } : {}),
      ...(ref.role ? { role: ref.role } : {}),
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
    const actualState = lookupCollectionVersion(snapshot, collection, entityId, expectedVersion.date);
    const actualHash = actualState.exists
      ? (actualState.contentHash ?? actualState.version ?? null)
      : null;

    if (actualHash !== expectedHash) {
      const reason: VersionConflict['reason'] =
        expectedHash === null
          ? 'created_concurrently'
          : !actualState.exists
            ? 'missing_or_deleted'
            : 'version_mismatch';
      return {
        collection,
        entityId,
        expected: expectedHash,
        actual: actualHash,
        reason,
      };
    }
    return null;
  }

  const expected = expectedVersion.expectedUpdatedAt ?? null;
  const actualState = lookupCollectionVersion(snapshot, collection, entityId, expectedVersion.date);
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
    if (
      expectedVersion.collection === 'notes'
      || expectedVersion.notePath !== undefined
      || expectedVersion.collection === 'memoryItems'
    ) {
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

    if (expectedVersion.collection === 'memoryItems') {
      const expectedUpdatedAt = expectedVersion.expectedUpdatedAt ?? null;
      const expectedHash = expectedVersion.expectedContentHash;
      if (!input.readMemoryVersion) {
        conflicts.push({
          collection: expectedVersion.collection,
          entityId: expectedVersion.entityId,
          expected: expectedHash ?? expectedUpdatedAt,
          actual: null,
          reason: 'memory_reader_unavailable',
        });
        continue;
      }
      const liveMemory = input.readMemoryVersion(expectedVersion.entityId);

      if (expectedUpdatedAt === null && (expectedHash === undefined || expectedHash === null)) {
        if (liveMemory !== null) {
          conflicts.push({
            collection: expectedVersion.collection,
            entityId: expectedVersion.entityId,
            expected: null,
            actual: liveMemory.updatedAt ?? liveMemory.contentHash,
            reason: 'created_concurrently',
          });
        }
        continue;
      }

      if (liveMemory === null) {
        conflicts.push({
          collection: expectedVersion.collection,
          entityId: expectedVersion.entityId,
          expected: expectedHash ?? expectedUpdatedAt,
          actual: null,
          reason: 'missing_or_deleted',
        });
        continue;
      }

      if (expectedUpdatedAt !== null && liveMemory.updatedAt !== expectedUpdatedAt) {
        conflicts.push({
          collection: expectedVersion.collection,
          entityId: expectedVersion.entityId,
          expected: expectedUpdatedAt,
          actual: liveMemory.updatedAt,
          reason: 'version_mismatch',
        });
        continue;
      }

      if (expectedHash !== undefined && expectedHash !== null && liveMemory.contentHash !== expectedHash) {
        conflicts.push({
          collection: expectedVersion.collection,
          entityId: expectedVersion.entityId,
          expected: expectedHash,
          actual: liveMemory.contentHash,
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
